import { EditingIntentSpec, ResearchFact, TimedSceneIntent } from '../aiDirector/types';
import { GEMINI_MODEL } from '../subtitles/geminiTranscriber';
import { MediaItem, StockMediaAttribution, VideoFormat } from '../types';

export const MISSING_STOCK_KEY_MESSAGE =
  "Zero Mod otomatik medya için Ayarlar'dan ücretsiz Pexels veya Pixabay API anahtarı ekleyin";

const PEXELS_API_BASE = 'https://api.pexels.com';
const PIXABAY_API_BASE = 'https://pixabay.com/api';
const WIKIMEDIA_COMMONS_API_BASE = 'https://commons.wikimedia.org/w/api.php';
const ALLOWED_WIKIMEDIA_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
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

export const IRRELEVANT_STOCK_BLACKLIST_TERMS: readonly string[] = [
  'cosmetics',
  'beauty',
  'makeup',
  'portrait woman',
  'cat',
  'feline',
  'pet',
];

const IRRELEVANT_STOCK_TERM_REGEXES: ReadonlyArray<{ term: string; re: RegExp }> = [
  { term: 'cosmetics', re: /\bcosmetics?\b/i },
  { term: 'beauty', re: /\bbeauty\b/i },
  { term: 'makeup', re: /\bmake\s*up\b/i },
  { term: 'portrait woman', re: /\bportrait\s+woman\b|\bwoman\s+portrait\b/i },
  { term: 'cat', re: /\bcats?\b/i },
  { term: 'feline', re: /\bfelines?\b/i },
  { term: 'pet', re: /\bpets?\b/i },
];

const SIMPLIFY_STOPWORDS = new Set([
  'a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by', 'as', 'into',
  've', 'ile', 'bir', 'bu', 'su', 'o', 'icin', 'için', 'de', 'da', 'gibi', 'veya',
  'cinematic', 'dramatic', 'aesthetic', 'beautiful', 'modern', 'epic', 'ultra', 'realistic',
  'dark', 'bright', 'glowing', 'vibrant', 'slow', 'motion', 'background', 'video', 'footage',
  'clip', 'shot', 'scene', 'view', 'style', 'look', 'mood', 'hd', '4k', 'uhd', '1080p', 'stock',
  'vertical', 'horizontal', 'landscape', 'closeup', 'close', 'up', 'wide', 'angle',
]);

const WATERMARK_HINT_RE =
  /\b(watermark|shutterstock|gettyimages|istockphoto|adobe\s*stock|alamy|depositphotos|dreamstime|123rf)\b/i;

const CINEMATIC_ATMOSPHERE_TERMS = [
  'cinematic',
  'documentary',
  'realistic',
  'landscape',
  'dramatic',
] as const;

export const LOW_STOCK_CONFIDENCE_THRESHOLD = 0.35;
export const STOCK_QUERY_CACHE_TTL_MS = 10 * 60 * 1000; // 10 min bounded TTL
export const STOCK_QUERY_CACHE_MAX_ENTRIES = 64; // 2 GB RAM protection

export type StockMediaSource = 'wikimedia' | 'pixabay';

export interface StockCandidate {
  provider: 'pexels' | 'pixabay' | 'wikimedia';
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
  description?: string;
  matchedQuery?: string;
  confidence?: number;
  lowConfidence?: boolean;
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
  intentId?: string;
  sourceStart?: number;
  sourceEnd?: number;
  subject?: string;
  action?: string;
  context?: string;
  evidence?: string;
  timingPrecision?: 'word' | 'approx';
}

export interface BuildStockQueriesOptions {
  prompt: string;
  intentSpec?: EditingIntentSpec;
  researchFacts?: ResearchFact[];
  transcriptWindows?: TranscriptWindowForStock[];
  timedIntents?: TimedSceneIntent[];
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
  timedIntents?: TimedSceneIntent[];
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
  /** When true, rejects candidates below LOW_STOCK_CONFIDENCE_THRESHOLD instead of returning unrelated stock. */
  strictRelevance?: boolean;
  /** When false (default), disables generic clouds/nature fallback when no topic pattern matches. */
  allowGenericMoodFallback?: boolean;
  /** Enables keyless Wikimedia Commons search (true in interactive/Zero/PlanJson modes). */
  allowWikimedia?: boolean;
  /** Forces Wikimedia Commons priority ahead of Pexels/Pixabay. */
  preferWikimedia?: boolean;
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
  lowConfidenceCount?: number;
  unmatchedIntentIds?: string[];
  cacheHits?: number;
}

const TR_TO_EN_DICT: Array<[RegExp, string]> = [
  [/(?:^|[^a-zçğıöşü])(dinozor|jurassic|tarih\s*öncesi|fosil|t-?rex)/i, 'prehistoric volcano forest fog'],
  [/(?:^|[^a-zçğıöşü])(volkan|volkanik|yanardağ|lav(?:\b|lar|ları)?|krater|magma)/i, 'volcano lava eruption crater'],
  [/(?:^|[^a-zçğıöşü])(buzul|kutup|karlı|buzdağı)/i, 'glacier ice polar arctic landscape'],
  [/(?:^|[^a-zçğıöşü])(çöl|kum\s*tepe|kumul|sahra)/i, 'desert sand dunes landscape'],
  [/(?:^|[^a-zçğıöşü])(mercan|resif|su\s*altı)/i, 'coral reef underwater ocean'],
  [/(?:^|[^a-zçğıöşü])(mikroçip|transistör|çip|yarı\s*iletken)/i, 'microchip silicon circuit technology'],
  [/(?:^|[^a-zçğıöşü])(rüzgar\s*türbin|türbin)/i, 'wind turbine renewable energy'],
  [/(?:^|[^a-zçğıöşü])(yağmur\s*orman)/i, 'tropical rainforest trees nature'],
  [/(?:^|[^a-zçğıöşü])(kanyon|vadi)/i, 'dramatic canyon valley landscape'],
  [/(?:^|[^a-zçğıöşü])(teleskop|astronomi)/i, 'telescope astronomy night sky stars'],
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

function isAllowedStockHost(
  url: string,
  provider: 'pexels' | 'pixabay' | 'wikimedia'
): boolean {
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
    if (provider === 'wikimedia') {
      return (
        parsed.hostname === 'commons.wikimedia.org' ||
        parsed.hostname === 'upload.wikimedia.org' ||
        parsed.hostname.endsWith('.wikimedia.org')
      );
    }
    return parsed.hostname === 'pixabay.com' || parsed.hostname.endsWith('.pixabay.com');
  } catch {
    return false;
  }
}

/**
 * Checks whether metadata/tags/description hit the off-topic blacklist
 * (cosmetics, beauty, makeup, portrait woman, cat, feline, pet),
 * unless the requested query explicitly asked for that term.
 */
export function isIrrelevantStockCandidate(
  haystackRaw: string,
  requestedQuery?: string
): boolean {
  const haystack = String(haystackRaw || '')
    .toLowerCase()
    .replace(/[-_/+]+/g, ' ');
  if (!haystack.trim()) return false;
  const queryNorm = String(requestedQuery || '')
    .toLowerCase()
    .replace(/[-_/+]+/g, ' ');
  for (const entry of IRRELEVANT_STOCK_TERM_REGEXES) {
    if (entry.re.test(haystack) && (!queryNorm || !entry.re.test(queryNorm))) {
      return true;
    }
  }
  return false;
}

const KNOWN_PROPER_ENTITY_RE =
  /\b(flappy\s*bird|angry\s*birds|minecraft|super\s*mario|mario|zelda|pokemon|pokémon|tetris|fortnite|roblox|pac-?man|gta|grand\s*theft\s*auto|counter-?strike|valorant|league\s*of\s*legends|dota|among\s*us|android|ios|iphone|ipad|macbook|macos|windows|linux|ubuntu|github|gitlab|google|youtube|netflix|spotify|instagram|tiktok|whatsapp|telegram|discord|reddit|twitch|steam|playstation|xbox|nintendo|sega|atari|nvidia|intel|amd|apple|microsoft|amazon|tesla|spacex|nasa|cern|wikipedia|wikimedia|openai|chatgpt|gemini|python|javascript|typescript|docker|kubernetes|titanic|apollo\s*\d*|chernobyl|einstein|tesla|newton|galileo|edison|da\s*vinci|ottoman|osmanl[ıi]|atat[uü]rk|istanbul|hagia\s*sophia|ayasofya|eiffel|colosseum|parthenon|stonehenge|machu\s*picchu|pyramids|world\s*war|wwii|ww2|cold\s*war|renaissance|mars\s*rover|voyager|hubble|james\s*webb)\b/i;

const GENERIC_TITLECASE_WORDS = new Set([
  'cinematic', 'dramatic', 'realistic', 'documentary', 'modern', 'ancient', 'dark', 'deep',
  'bright', 'vertical', 'horizontal', 'landscape', 'portrait', 'closeup', 'footage', 'video',
  'photo', 'image', 'scene', 'view', 'shot', 'clip', 'night', 'day', 'sunset', 'sunrise',
  'space', 'ocean', 'forest', 'mountain', 'city', 'skyline', 'clouds', 'volcano', 'science',
  'technology', 'nature', 'wildlife', 'history', 'future', 'background', 'stock',
]);

/**
 * Detects proper nouns, games, apps, brands, historical events, monuments, or specific named entities
 * that generic stock libraries (Pixabay/Pexels) typically lack and Wikimedia Commons handles accurately.
 */
export function isProperNounOrBrandQuery(query: string): boolean {
  const raw = String(query || '').trim();
  if (!raw || raw.length < 2) return false;

  if (KNOWN_PROPER_ENTITY_RE.test(raw)) return true;
  if (/["'«»“”][^"'«»“”]{2,}["'«»“”]/.test(raw)) return true;

  // CamelCase / mixed brand casing like GitHub, iPhone, YouTube, PlayStation, macOS, OpenAI
  if (/(?:[a-z][A-Z]|[A-Z]{2,}[a-z]|[A-Z][a-z]+[A-Z])/.test(raw)) return true;

  // Model numbers / coded historical entities like PS5, F-16, B-29, Apollo 11, V2
  if (/\b(?:[A-Z]{1,4}-?\d{1,4}|[A-Za-z]+\s+\d{1,4})\b/.test(raw)) return true;

  const words = raw.split(/\s+/).filter((w) => w.length >= 2);
  let titleCasedNonGeneric = 0;
  for (let i = 0; i < words.length; i += 1) {
    const clean = words[i].replace(/^[^A-Za-zÇĞIİÖŞÜçğıöşü]+|[^A-Za-zÇĞIİÖŞÜçğıöşü0-9]+$/g, '');
    if (!clean || clean.length < 2) continue;
    const isUpperFirst = /^[A-ZÇĞIİÖŞÜ]/.test(clean) && /[a-zçğıöşü]/.test(clean);
    const isAcronym = /^[A-ZÇĞIİÖŞÜ]{2,}$/.test(clean);
    const lower = clean.toLowerCase();
    if ((isUpperFirst || isAcronym) && !GENERIC_TITLECASE_WORDS.has(lower)) {
      // Mid-sentence TitleCase strongly indicates a proper noun; >=2 TitleCase words too
      if (i > 0 || isAcronym) return true;
      titleCasedNonGeneric += 1;
    }
  }
  return titleCasedNonGeneric >= 2;
}

/**
 * Generates progressive fallback queries from specific -> simplified (2 core keywords -> 1 core keyword).
 * Used when a long/over-specified stockQuery returns 0 usable results.
 */
export function buildSimplifiedStockQueries(rawQuery: string): string[] {
  const trimmed = String(rawQuery || '').trim().replace(/\s+/g, ' ');
  if (!trimmed) return [];

  const out: string[] = [trimmed];
  const seen = new Set<string>([trimmed.toLowerCase()]);

  const tokens = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const meaningful = tokens.filter((t) => !SIMPLIFY_STOPWORDS.has(t));
  const pool = meaningful.length > 0 ? meaningful : tokens;
  const uniquePool = Array.from(new Set(pool));

  if (uniquePool.length >= 2) {
    const twoWord = uniquePool.slice(0, 2).join(' ');
    if (!seen.has(twoWord)) {
      seen.add(twoWord);
      out.push(twoWord);
    }
    const lastTwo = uniquePool.slice(-2).join(' ');
    if (!seen.has(lastTwo) && lastTwo !== twoWord) {
      seen.add(lastTwo);
      out.push(lastTwo);
    }
  }
  if (uniquePool.length >= 1) {
    const primary = uniquePool[0];
    if (!seen.has(primary)) {
      seen.add(primary);
      out.push(primary);
    }
  }
  return out;
}

/**
 * Checks metadata, tags, title, author, and URLs against the strict green-screen / junk / off-topic blacklist.
 */
export function isBlacklistedStockCandidate(
  candidate: Pick<
    StockCandidate,
    'tags' | 'description' | 'author' | 'sourceUrl' | 'downloadUrl' | 'isWatermarked'
  >,
  requestedQuery?: string
): boolean {
  if (candidate.isWatermarked) return true;
  const haystack = `${candidate.tags || ''} ${candidate.description || ''} ${candidate.author || ''} ${candidate.sourceUrl || ''} ${candidate.downloadUrl || ''}`
    .toLowerCase()
    .replace(/[-_/+]+/g, ' ');
  if (WATERMARK_HINT_RE.test(haystack)) return true;
  for (const term of STOCK_BLACKLIST_TERMS) {
    if (haystack.includes(term)) return true;
  }
  if (isIrrelevantStockCandidate(haystack, requestedQuery)) return true;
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

    if (!img.complete || img.naturalWidth <= 0 || img.naturalHeight <= 0) {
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
  const cleanedRaw = (rawQuery || '')
    .replace(/\b(green\s*screen|greenscreen|chroma\s*key|chroma|blue\s*screen|isolated|3d\s*render|transparent|alpha\s*channel|mockup|clipart|sticker|emoji|cartoon|white\s*background|solid\s*background)\b/gi, ' ')
    .replace(/[^a-zA-Z0-9ÇĞIİÖŞÜçğıöşü\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleanedRaw && isProperNounOrBrandQuery(cleanedRaw)) {
    return cleanedRaw.slice(0, 64).trim();
  }

  let clean = cleanedRaw
    .toLowerCase()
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
 * Returns empty string when no meaningful keyword remains (never falls back to unrelated 'nature landscape').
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
  if (words.length === 1) return words[0];
  return '';
}

/**
 * Returns an era/topic-appropriate Tier 3 query ONLY when a concrete topic pattern matches.
 * Returns null instead of generic clouds/sky so callers never inject unrelated stock footage.
 */
export function findTopicMoodFallbackQuery(
  prompt: string,
  researchFacts?: ResearchFact[]
): string | null {
  const combined = `${prompt || ''} ${(researchFacts ?? []).map((f) => f.title).join(' ')}`;
  for (const [pattern, query] of MOOD_FALLBACK_QUERIES) {
    if (pattern.test(combined)) return query;
  }
  return null;
}

/**
 * Returns an atmospheric, era-appropriate Tier 3 cinematic fallback query.
 */
export function getTier3MoodFallbackQuery(prompt: string, researchFacts?: ResearchFact[]): string {
  return findTopicMoodFallbackQuery(prompt, researchFacts) ?? DEFAULT_CINEMATIC_FALLBACK;
}

const STOCK_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'into', 'onto', 'over', 'near', 'view', 'shot',
  'clip', 'video', 'photo', 'image', 'cinematic', 'documentary', 'realistic', 'dramatic',
  'bir', 'ile', 'icin', 'olan', 'gibi', 'cok', 'daha', 'ancak', 'fakat', 'veya', 'yani',
]);

function normalizeTokenText(text: string): string {
  return (text || '')
    .toLocaleLowerCase('tr-TR')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeStockKeywords(text: string): Set<string> {
  const norm = normalizeTokenText(text);
  if (!norm) return new Set();
  const rawTokens = norm
    .split(' ')
    .filter((w) => w.length >= 3 && !STOCK_STOP_WORDS.has(w));
  const expanded = new Set<string>(rawTokens);

  // Also map Turkish spoken terms into canonical English search terms
  for (const [pattern, enQuery] of TR_TO_EN_DICT) {
    pattern.lastIndex = 0;
    if (pattern.test(text)) {
      for (const ew of normalizeTokenText(enQuery).split(' ')) {
        if (ew.length >= 3 && !STOCK_STOP_WORDS.has(ew)) expanded.add(ew);
      }
    }
  }
  return expanded;
}

/**
 * Scores relevance between a timed scene intent / narration window and provider
 * `description` + `tags` ONLY (ignoring file names and author strings).
 */
export function scoreStockMetadataConfidence(
  intentText: string,
  metadata: {
    description?: string;
    tags?: string[] | string;
    subject?: string;
    action?: string;
    context?: string;
  }
): { confidence: number; matchedTokens: string[] } {
  const queryCombined = [intentText, metadata.subject, metadata.action, metadata.context]
    .filter(Boolean)
    .join(' ');
  const queryTokens = tokenizeStockKeywords(queryCombined);
  const tagString = Array.isArray(metadata.tags)
    ? metadata.tags.join(' ')
    : metadata.tags || '';
  const candidateMetaText = `${metadata.description || ''} ${tagString}`.trim();
  const candidateTokens = tokenizeStockKeywords(candidateMetaText);

  if (queryTokens.size === 0 || candidateTokens.size === 0) {
    return { confidence: 0, matchedTokens: [] };
  }

  const matchedTokens: string[] = [];
  for (const qt of queryTokens) {
    if (
      candidateTokens.has(qt) ||
      Array.from(candidateTokens).some(
        (ct) => ct.length >= 4 && qt.length >= 4 && (ct.startsWith(qt) || qt.startsWith(ct))
      )
    ) {
      matchedTokens.push(qt);
    }
  }

  if (matchedTokens.length === 0) {
    return { confidence: 0, matchedTokens: [] };
  }

  const denom = Math.max(2, Math.min(5, candidateTokens.size));
  const recallOnQuery = matchedTokens.length / Math.max(1, Math.min(4, queryTokens.size));
  const precisionOnMeta = matchedTokens.length / denom;
  const rawConfidence = Math.min(
    0.98,
    0.26 + Math.min(0.45, recallOnQuery * 0.4) + Math.min(0.28, precisionOnMeta * 0.28)
  );
  return {
    confidence: Math.round(rawConfidence * 100) / 100,
    matchedTokens,
  };
}

/**
 * Converts structured `TimedSceneIntent` records into `TranscriptWindowForStock` windows
 * preserving exact `[start..end]`, `sourceStart`/`sourceEnd`, and semantic metadata.
 */
export function timedIntentsToTranscriptWindows(
  intents?: TimedSceneIntent[]
): TranscriptWindowForStock[] {
  if (!Array.isArray(intents) || intents.length === 0) return [];
  return intents.map((it) => ({
    startSec: it.timelineStart,
    endSec: it.timelineEnd,
    text: it.spokenText,
    intentId: it.id,
    sourceStart: it.sourceStart,
    sourceEnd: it.sourceEnd,
    subject: it.subject,
    action: it.action,
    context: it.context,
    evidence: it.evidence,
    timingPrecision: it.timingPrecision,
  }));
}

/**
 * Groups spoken subtitle/transcript segments into dynamic `[startSec..endSec]` narration
 * windows along natural sentence boundaries WITHOUT a 16-window compression cap.
 */
export function extractTranscriptWindowsForStockQueries(
  subtitles?: Array<{ startSec: number; endSec: number; words: Array<{ text: string }> }>,
  targetCount?: number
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

  // Group into natural sentence-bounded windows cleanly (never capped at 16!)
  const dynamicWindows: TranscriptWindowForStock[] = [];
  let acc: typeof cleanSegs = [];
  const flushAcc = () => {
    if (acc.length === 0) return;
    dynamicWindows.push({
      startSec: acc[0].startSec,
      endSec: acc[acc.length - 1].endSec,
      text: acc.map((x) => x.text).join(' ').slice(0, 260).trim(),
    });
    acc = [];
  };

  const desired =
    targetCount !== undefined && Number.isFinite(targetCount) && targetCount > 0
      ? Math.max(1, Math.round(targetCount))
      : undefined;

  for (let i = 0; i < cleanSegs.length; i += 1) {
    const seg = cleanSegs[i];
    acc.push(seg);
    const span = seg.endSec - acc[0].startSec;
    const endsSentence = /[.!?…]+["')»]?$/.test(seg.text);
    const nextPause = i + 1 < cleanSegs.length ? cleanSegs[i + 1].startSec - seg.endSec : 0;
    if (
      (endsSentence && span >= 2.2) ||
      nextPause >= 0.45 ||
      span >= 4.8 ||
      (desired !== undefined && cleanSegs.length <= desired)
    ) {
      flushAcc();
    }
  }
  flushAcc();

  if (desired === undefined) {
    return dynamicWindows;
  }

  if (dynamicWindows.length <= desired) return dynamicWindows;

  // Cluster smoothly only down to requested targetCount without any 16-item ceiling
  const chunkSize = dynamicWindows.length / desired;
  const windows: TranscriptWindowForStock[] = [];
  for (let i = 0; i < desired; i += 1) {
    const startIdx = Math.floor(i * chunkSize);
    const endIdx = Math.min(dynamicWindows.length, Math.max(startIdx + 1, Math.floor((i + 1) * chunkSize)));
    const slice = dynamicWindows.slice(startIdx, endIdx);
    if (slice.length === 0) continue;
    windows.push({
      startSec: slice[0].startSec,
      endSec: slice[slice.length - 1].endSec,
      text: slice.map((x) => x.text).join(' ').slice(0, 260).trim(),
    });
  }
  return windows;
}

/**
 * Matches downloaded stock media items directly to each `[startSec..endSec]` narration window
 * strictly via provider `description` & `tags` (NEVER author or filenames when provider metadata exists),
 * returning confidence & `fallbackToGraphicCard` when relevance is below threshold.
 */
export function matchStockMediaToSceneWindows(params: {
  stockItems: MediaItem[];
  windows: TranscriptWindowForStock[];
  minConfidence?: number;
}): Array<{
  window: TranscriptWindowForStock;
  mediaId: string;
  queryHint: string;
  confidence: number;
  lowConfidence: boolean;
  fallbackToGraphicCard: boolean;
}> {
  const { stockItems, windows } = params;
  const minConf = params.minConfidence ?? LOW_STOCK_CONFIDENCE_THRESHOLD;
  if (stockItems.length === 0 || windows.length === 0) return [];

  const itemHints = stockItems.map((it) => {
    const hasProviderMeta = Boolean(it.stockAttribution);
    const providerDescription = it.stockAttribution?.description ?? '';
    const providerTags = Array.isArray(it.stockAttribution?.tags)
      ? it.stockAttribution!.tags.join(' ')
      : '';
    // Strictly avoid filename & author whenever stockAttribution exists!
    const fallbackLegacyStem = !hasProviderMeta ? it.name || '' : '';
    const metaDesc = hasProviderMeta ? providerDescription : fallbackLegacyStem;
    const metaTags = hasProviderMeta ? providerTags : '';
    return {
      item: it,
      metaDesc,
      metaTags,
    };
  });

  const results: Array<{
    window: TranscriptWindowForStock;
    mediaId: string;
    queryHint: string;
    confidence: number;
    lowConfidence: boolean;
    fallbackToGraphicCard: boolean;
  }> = [];
  let prevMediaId = '';

  for (let i = 0; i < windows.length; i += 1) {
    const win = windows[i];
    const queryFromIntent =
      win.subject || win.action || win.context
        ? `${win.subject ?? ''} ${win.action ?? ''} ${win.context ?? ''}`.trim()
        : '';
    const mappedEn =
      queryFromIntent || buildDeterministicStockQueries(win.text, undefined, 2).join(' ');

    let bestIdx = -1;
    let bestConfidence = -1;

    for (let j = 0; j < itemHints.length; j += 1) {
      const candidate = itemHints[j];
      if (stockItems.length > 1 && candidate.item.id === prevMediaId) continue;

      const metaCheck = scoreStockMetadataConfidence(
        `${win.text} ${mappedEn}`,
        {
          description: candidate.metaDesc,
          tags: candidate.metaTags,
          subject: win.subject,
          action: win.action,
          context: win.context,
        }
      );

      let score = metaCheck.confidence;
      if (score > 0 && j === i % stockItems.length) {
        score = Math.min(0.99, score + 0.02);
      }
      if (score > bestConfidence) {
        bestConfidence = score;
        bestIdx = j;
      }
    }

    const chosen = bestIdx >= 0 ? stockItems[bestIdx] : undefined;
    const confidence = bestConfidence > 0 ? Math.round(bestConfidence * 100) / 100 : 0;
    const lowConfidence = !chosen || confidence < minConf;
    if (chosen && !lowConfidence) {
      prevMediaId = chosen.id;
    }

    results.push({
      window: win,
      mediaId: !lowConfidence && chosen ? chosen.id : '',
      queryHint: mappedEn,
      confidence,
      lowConfidence,
      fallbackToGraphicCard: lowConfidence,
    });
  }

  return results;
}

/**
 * Generates an atmospheric English search query directly from a `TimedSceneIntent`'s
 * structured `subject`, `action`, and `context`.
 */
export function buildStockQueryFromTimedIntent(
  intent: Pick<TimedSceneIntent, 'subject' | 'action' | 'context' | 'spokenText'>,
  seedIdx = 0
): string {
  if (intent.subject && isProperNounOrBrandQuery(intent.subject)) {
    return enhanceStockQueryForCinema(intent.subject.trim(), seedIdx);
  }
  const parts: string[] = [];
  if (intent.subject && intent.subject.trim()) {
    parts.push(intent.subject.trim());
  }
  const combinedSource = `${intent.spokenText} ${intent.context ?? ''} ${intent.action ?? ''}`;
  for (const [pattern, enQuery] of TR_TO_EN_DICT) {
    pattern.lastIndex = 0;
    if (pattern.test(combinedSource)) {
      parts.push(enQuery);
      break;
    }
  }
  if (intent.context && /^[a-zA-Z0-9\s-]+$/.test(intent.context.trim())) {
    const contextWords = intent.context.trim().split(/\s+/).slice(0, 2).join(' ');
    if (contextWords) parts.push(contextWords);
  }
  if (intent.action && /^[a-zA-Z0-9\s-]+$/.test(intent.action.trim()) && parts.length < 2) {
    const actionWord = intent.action.trim().split(/\s+/)[0];
    if (actionWord) parts.push(actionWord);
  }

  const dedupedWords: string[] = [];
  const seenW = new Set<string>();
  for (const w of parts.join(' ').toLowerCase().split(/\s+/)) {
    if (w.length < 3 || seenW.has(w)) continue;
    seenW.add(w);
    dedupedWords.push(w);
    if (dedupedWords.length >= 4) break;
  }
  return enhanceStockQueryForCinema(dedupedWords.join(' '), seedIdx);
}

/**
 * Deterministic local query builder supporting structured `TimedSceneIntent` records,
 * transcript windows (no 16-window limit), research facts, and prompt context.
 */
export function buildDeterministicStockQueries(
  prompt: string,
  researchFacts: ResearchFact[] | undefined,
  targetCount: number,
  transcriptWindows?: TranscriptWindowForStock[],
  timedIntents?: TimedSceneIntent[]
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

  const maxWanted = Math.max(2, Math.round(targetCount || 6));

  if (prompt && isProperNounOrBrandQuery(prompt)) {
    add(prompt.trim());
  }

  if (Array.isArray(timedIntents) && timedIntents.length > 0) {
    for (let i = 0; i < timedIntents.length; i += 1) {
      if (queries.length >= maxWanted) break;
      add(buildStockQueryFromTimedIntent(timedIntents[i], i));
    }
  }

  // Prefer exact per-window [startSec..endSec] narration queries when transcript exists
  if (Array.isArray(transcriptWindows) && transcriptWindows.length > 0) {
    for (const win of transcriptWindows) {
      if (queries.length >= maxWanted) break;
      if (win.subject || win.action || win.context) {
        add(
          buildStockQueryFromTimedIntent(
            {
              subject: win.subject ?? '',
              action: win.action ?? '',
              context: win.context ?? '',
              spokenText: win.text,
            },
            queries.length
          )
        );
        continue;
      }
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
    const topicFallback = findTopicMoodFallbackQuery(prompt, researchFacts);
    if (topicFallback) {
      add(topicFallback);
    }
  }

  return queries.slice(0, maxWanted);
}

/**
 * Generates concrete per-scene English stock search queries using ONLY `gemini-3.5-flash-lite`
 * when a Gemini API key is available, falling back deterministically if absent/offline.
 */
export async function buildStockSearchQueries(
  options: BuildStockQueriesOptions
): Promise<string[]> {
  const { prompt, researchFacts, transcriptWindows, timedIntents, targetCount, geminiApiKey, signal } =
    options;
  const effectiveWindows =
    transcriptWindows && transcriptWindows.length > 0
      ? transcriptWindows
      : timedIntentsToTranscriptWindows(timedIntents);
  const maxQueries = Math.max(2, Math.round(targetCount || effectiveWindows.length || 6));
  const fallback = buildDeterministicStockQueries(
    prompt,
    researchFacts,
    maxQueries,
    effectiveWindows,
    timedIntents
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
    effectiveWindows.length > 0
      ? effectiveWindows
          .slice(0, maxQueries)
          .map((w) => {
            const semHint = w.subject ? ` | konu=${w.subject}` : '';
            return `[${w.startSec.toFixed(1)}-${w.endSec.toFixed(1)}s] ${w.text.slice(0, 110)}${semHint}`;
          })
          .join('\n')
      : '';

  const instruction = [
    'Sen bir sinematik stok medya arama uzmanısın. Aşağıdaki Türkçe video fikri, sahne zaman aralıklarındaki anlatım cümleleri ve araştırma özetine göre Pexels/Pixabay araması için gerçekçi, atmosferik İNGİLİZCE arama terimleri üret.',
    windowLines ? 'HER zaman aralığı ([startSec..endSec]) için birebir o cümlede anlatılan görseli yansıtan sorgu üret; rastgele genel sorgu üretme.' : '',
    'KESİN YASAK: ASLA green screen, chroma key, blue screen, isolated, transparent, 3d render isolated, mockup, white background tarzı terimler kullanma.',
    'TERCİH: Uygun olduğunda cinematic, documentary, realistic, landscape, dramatic gibi doğal atmosfer kelimelerini kullan.',
    `En fazla ${maxQueries} kısa İngilizce arama ifadesi döndür (her biri 2-4 kelime, yalnızca JSON dizisi: ["query 1","query 2"]). Açıklama yazma.`,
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
          maxOutputTokens: Math.min(800, 120 + maxQueries * 16),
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
  onBlacklistReject?: (c: StockCandidate) => void,
  preferWikimedia = false
): StockCandidate[] {
  const scored: Array<{ c: StockCandidate; score: number }> = [];
  const seenLocal = new Set<string>();

  for (const c of candidates) {
    if (isBlacklistedStockCandidate(c, c.matchedQuery)) {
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
    if (preferWikimedia && c.provider === 'wikimedia') score += 20;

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

function extractPexelsUrlSlugDescription(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    const segs = parsed.pathname.split('/').filter(Boolean);
    const slugSeg = segs.find((s) => s !== 'video' && s !== 'photo' && !/^\d+$/.test(s));
    if (!slugSeg) return '';
    return slugSeg.replace(/-\d+$/, '').replace(/[-_]+/g, ' ').trim();
  } catch {
    return '';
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
      alt?: string;
      tags?: string[];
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
    const providerAlt = typeof v.alt === 'string' ? v.alt.trim() : '';
    const slugDesc = extractPexelsUrlSlugDescription(v.url);
    const providerTags = Array.isArray(v.tags) ? v.tags.join(', ').trim() : '';
    const desc = providerAlt || slugDesc;
    const tags = providerTags || slugDesc || providerAlt;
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
      tags,
      description: desc || tags,
      matchedQuery: query,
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
    const desc = (p.alt || extractPexelsUrlSlugDescription(p.url) || '').trim();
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
      tags: desc,
      description: desc,
      matchedQuery: query,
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
    const providerTags = (h.tags || '').trim();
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
      tags: providerTags,
      description: providerTags,
      matchedQuery: query,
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
    const providerTags = (p.tags || '').trim();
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
      tags: providerTags,
      description: providerTags,
      matchedQuery: query,
    });
  }

  return out;
}

function stripWikimediaHtml(raw?: string): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Searches Wikimedia Commons File namespace (`gsrnamespace=6`) with `origin=*` (CORS-safe, keyless),
 * strictly filtering to valid raster images (`image/jpeg`, `image/png`, `image/webp`) and clean resolution.
 */
export async function searchWikimediaCommonsCandidates(params: {
  query: string;
  fetchImpl: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<StockCandidate[]> {
  const cleanQuery = (params.query || '').trim();
  if (!cleanQuery) return [];
  const timeoutMs = params.timeoutMs ?? 12_000;

  const url = `${WIKIMEDIA_COMMONS_API_BASE}?action=query&generator=search&gsrnamespace=6&gsrsearch=${encodeURIComponent(
    cleanQuery
  )}&gsrlimit=12&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1280&format=json&origin=*`;

  const json = (await fetchJsonSafely(url, {}, params.fetchImpl, timeoutMs, params.signal)) as {
    query?: {
      pages?: Record<
        string,
        {
          pageid?: number;
          title?: string;
          index?: number;
          imageinfo?: Array<{
            url?: string;
            thumburl?: string;
            thumbwidth?: number;
            thumbheight?: number;
            descriptionurl?: string;
            mime?: string;
            width?: number;
            height?: number;
            extmetadata?: {
              Artist?: { value?: string };
              ImageDescription?: { value?: string };
              ObjectName?: { value?: string };
              Categories?: { value?: string };
            };
          }>;
        }
      >;
    };
  } | null;

  const pages = Object.values(json?.query?.pages ?? {}).sort(
    (a, b) => Number(a.index ?? 999) - Number(b.index ?? 999)
  );
  const out: StockCandidate[] = [];

  for (const page of pages) {
    const info = page.imageinfo?.[0];
    if (!info) continue;
    const mime = (info.mime || '').toLowerCase().trim();
    if (!ALLOWED_WIKIMEDIA_MIMES.has(mime)) continue;

    const origW = Number(info.width || 0);
    const origH = Number(info.height || 0);
    if (origW < MIN_DIMENSION_PX || origH < MIN_DIMENSION_PX) continue;

    const origOkForRam = Math.max(origW, origH) <= 1920 && Math.min(origW, origH) <= MAX_VIDEO_DIMENSION;
    let downloadUrl = '';
    let width = origW;
    let height = origH;

    if (origOkForRam && info.url && isAllowedStockHost(info.url, 'wikimedia')) {
      downloadUrl = info.url;
    } else if (info.thumburl && isAllowedStockHost(info.thumburl, 'wikimedia')) {
      downloadUrl = info.thumburl;
      width = Number(info.thumbwidth || 0);
      height = Number(info.thumbheight || 0);
      if (width <= 0 || height <= 0) {
        const scale = Math.min(1, 1280 / Math.max(1, origW));
        width = Math.round(origW * scale);
        height = Math.round(origH * scale);
      }
    } else if (info.url && isAllowedStockHost(info.url, 'wikimedia')) {
      downloadUrl = info.url;
      const scale = Math.min(1, MAX_VIDEO_DIMENSION / Math.max(1, Math.min(origW, origH)));
      width = Math.round(origW * scale);
      height = Math.round(origH * scale);
    }

    if (!downloadUrl || width < MIN_DIMENSION_PX || height < MIN_DIMENSION_PX) continue;
    if (Math.min(width, height) > MAX_VIDEO_DIMENSION || Math.max(width, height) > 1920) {
      if (info.thumburl && isAllowedStockHost(info.thumburl, 'wikimedia')) {
        downloadUrl = info.thumburl;
        const scale = Math.min(1, MAX_VIDEO_DIMENSION / Math.max(1, Math.min(origW, origH)), 1920 / Math.max(1, Math.max(origW, origH)));
        width = Math.round(origW * scale);
        height = Math.round(origH * scale);
      } else {
        continue;
      }
    }

    const thumbUrl =
      info.thumburl && isAllowedStockHost(info.thumburl, 'wikimedia')
        ? info.thumburl
        : downloadUrl;

    const cleanFileTitle = (page.title || '')
      .replace(/^File:/i, '')
      .replace(/\.[a-z0-9]{2,5}$/i, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    const metaDesc = stripWikimediaHtml(
      info.extmetadata?.ImageDescription?.value || info.extmetadata?.ObjectName?.value
    ).slice(0, 220);
    const categories = stripWikimediaHtml(info.extmetadata?.Categories?.value)
      .split('|')
      .map((c) => c.trim())
      .filter((c) => c.length >= 2)
      .slice(0, 8)
      .join(', ');
    const artist = stripWikimediaHtml(info.extmetadata?.Artist?.value).slice(0, 80) || 'Wikimedia Commons';
    const description = [cleanFileTitle, metaDesc].filter(Boolean).join(' — ').slice(0, 240);
    const tags = [cleanFileTitle, categories].filter(Boolean).join(', ');
    const sourceUrl =
      info.descriptionurl && isSafeHttpsUrl(info.descriptionurl)
        ? info.descriptionurl
        : page.title
          ? `https://commons.wikimedia.org/wiki/${encodeURIComponent(page.title.replace(/\s+/g, '_'))}`
          : 'https://commons.wikimedia.org';

    out.push({
      provider: 'wikimedia',
      id: `wm_${page.pageid ?? out.length + 1}`,
      kind: 'image',
      width,
      height,
      downloadUrl,
      thumbnailUrl: thumbUrl,
      sourceUrl,
      author: artist,
      mimeType: mime,
      tags,
      description: description || cleanFileTitle,
      matchedQuery: cleanQuery,
    });
  }

  return out;
}

export function buildMediaItemFromStockCandidate(
  cand: StockCandidate,
  blob: Blob,
  suffixIndex = 0
): { item: MediaItem; attribution: StockMediaAttribution } {
  const objectUrl =
    typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(blob)
      : cand.downloadUrl;

  const tagList = (cand.tags || '')
    .split(/[,;]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .slice(0, 12);

  const attribution: StockMediaAttribution = {
    provider: cand.provider,
    id: cand.id,
    author: cand.author,
    authorUrl: cand.authorUrl,
    sourceUrl: cand.sourceUrl,
    kind: cand.kind,
    description: (cand.description || cand.tags || '').trim() || undefined,
    tags: tagList.length > 0 ? tagList : undefined,
    matchedQuery: cand.matchedQuery,
    confidence: cand.confidence,
    lowConfidence: cand.lowConfidence,
  };

  const ext =
    cand.kind === 'video'
      ? 'mp4'
      : cand.mimeType === 'image/png'
        ? 'png'
        : cand.mimeType === 'image/webp'
          ? 'webp'
          : 'jpg';
  const rawLabel = (cand.description || cand.tags || '')
    .replace(/[^a-zA-Z0-9ÇĞIİÖŞÜçğıöşü\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 28);
  const item: MediaItem = {
    id: `stock_${cand.provider}_${cand.id}_${Date.now()}_${suffixIndex}`,
    name: rawLabel ? `${rawLabel}.${ext}` : `Stok Sahne ${suffixIndex + 1}.${ext}`,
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

  return { item, attribution };
}

/**
 * Interactive single-source stock search used by Wero Studio's per-scene "Medya Değiştir" modal
 * with a one-click Wikimedia Commons / Pixabay tab switcher.
 */
export async function searchInteractiveStockMedia(params: {
  query: string;
  source: StockMediaSource;
  targetFormat: VideoFormat;
  pixabayApiKey?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{
  candidates: StockCandidate[];
  warning?: string;
  missingKeyForSource?: boolean;
}> {
  const cleanQuery = (params.query || '').trim();
  if (!cleanQuery) {
    return { candidates: [], warning: 'Arama yapmak için bir ifade yazın.' };
  }
  const fetchImpl = params.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl) {
    return { candidates: [], warning: 'Ağ bağlantısı kullanılamıyor.' };
  }
  const timeoutMs = params.timeoutMs ?? 12_000;

  let rawCandidates: StockCandidate[] = [];
  if (params.source === 'wikimedia') {
    rawCandidates = await searchWikimediaCommonsCandidates({
      query: cleanQuery,
      fetchImpl,
      timeoutMs,
      signal: params.signal,
    });
  } else {
    const key = (params.pixabayApiKey ?? '').trim();
    if (!key) {
      return {
        candidates: [],
        missingKeyForSource: true,
        warning: 'Pixabay araması için API anahtarı gerekli; ücretsiz Wikimedia sekmesini kullanabilirsiniz.',
      };
    }
    rawCandidates = await searchPixabayCandidates({
      query: cleanQuery,
      targetFormat: params.targetFormat,
      apiKey: key,
      fetchImpl,
      timeoutMs,
      signal: params.signal,
    });
  }

  const ranked = scoreAndFilterStockCandidates(
    rawCandidates,
    params.targetFormat,
    new Set(),
    new Set(),
    undefined,
    params.source === 'wikimedia'
  );

  return {
    candidates: ranked.slice(0, 12),
    warning:
      ranked.length === 0
        ? `"${cleanQuery}" için ${params.source === 'wikimedia' ? 'Wikimedia Commons' : 'Pixabay'} üzerinde uygun medya bulunamadı.`
        : undefined,
  };
}

/**
 * Downloads a single user-selected stock candidate into a session MediaItem ready for scene assignment.
 */
export async function downloadStockCandidateAsMediaItem(
  cand: StockCandidate,
  fetchImplArg?: typeof fetch,
  signal?: AbortSignal,
  timeoutMs = 15_000
): Promise<MediaItem | null> {
  const fetchImpl = fetchImplArg ?? (typeof fetch === 'function' ? fetch : undefined);
  if (!fetchImpl || !isSafeHttpsUrl(cand.downloadUrl) || signal?.aborted) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  try {
    const res = await fetchImpl(cand.downloadUrl, {
      method: 'GET',
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    return buildMediaItemFromStockCandidate(cand, blob, 0).item;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onParentAbort);
  }
}

interface StockQueryCacheEntry {
  cachedAt: number;
  candidates: StockCandidate[];
}

const stockQueryCache = new Map<string, StockQueryCacheEntry>();

export function clearStockQueryCacheForTest(): void {
  stockQueryCache.clear();
}

export function getStockQueryCacheSizeForTest(): number {
  return stockQueryCache.size;
}

function hashKeyFingerprint(secret: string): string {
  if (!secret) return 'none';
  let h = 2166136261;
  for (let i = 0; i < secret.length; i += 1) {
    h ^= secret.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function buildStockQueryCacheKey(
  query: string,
  targetFormat: VideoFormat,
  pexelsKey: string,
  pixabayKey: string,
  allowWikimedia: boolean,
  preferWikimedia: boolean
): string {
  const normalizedQ = normalizeTokenText(query);
  const pxFp = pexelsKey ? `px_${hashKeyFingerprint(pexelsKey)}` : '-';
  const pbFp = pixabayKey ? `pb_${hashKeyFingerprint(pixabayKey)}` : '-';
  const wmFp = allowWikimedia ? (preferWikimedia ? 'wm1' : 'wmF') : 'wm0';
  return `${pxFp}:${pbFp}:${wmFp}:${targetFormat}:${normalizedQ}`;
}

async function queryPoolForBothProviders(params: {
  query: string;
  targetFormat: VideoFormat;
  pexelsKey: string;
  pixabayKey: string;
  allowWikimedia: boolean;
  preferWikimedia: boolean;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
  nowMs?: number;
}): Promise<{ candidates: StockCandidate[]; cacheHit: boolean }> {
  const isEntityQuery = params.preferWikimedia || isProperNounOrBrandQuery(params.query);
  const cacheKey = buildStockQueryCacheKey(
    params.query,
    params.targetFormat,
    params.pexelsKey,
    params.pixabayKey,
    params.allowWikimedia,
    isEntityQuery
  );
  const now = params.nowMs ?? Date.now();
  const cached = stockQueryCache.get(cacheKey);
  if (cached && now - cached.cachedAt <= STOCK_QUERY_CACHE_TTL_MS) {
    // Refresh LRU order
    stockQueryCache.delete(cacheKey);
    stockQueryCache.set(cacheKey, cached);
    return {
      candidates: cached.candidates.map((c) => ({ ...c })),
      cacheHit: true,
    };
  } else if (cached) {
    stockQueryCache.delete(cacheKey);
  }

  const pool: StockCandidate[] = [];
  const queryStockApis = async (): Promise<StockCandidate[]> => {
    const stockHits: StockCandidate[] = [];
    if (params.pexelsKey) {
      stockHits.push(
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
      stockHits.push(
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
    return stockHits;
  };

  if (params.allowWikimedia && isEntityQuery) {
    // Smart priority: proper noun / brand / game / app / historical event -> Wikimedia Commons first
    const wmHits = await searchWikimediaCommonsCandidates({
      query: params.query,
      fetchImpl: params.fetchImpl,
      timeoutMs: params.timeoutMs,
      signal: params.signal,
    });
    pool.push(...wmHits);
    const cleanWmCount = wmHits.filter((c) => !isBlacklistedStockCandidate(c, params.query)).length;
    if (cleanWmCount < 2 && (params.pexelsKey || params.pixabayKey) && !params.signal?.aborted) {
      pool.push(...(await queryStockApis()));
    }
  } else {
    const stockHits = await queryStockApis();
    pool.push(...stockHits);

    // Smart fallback: if Pexels/Pixabay keys are absent OR yielded 0 clean/confident hits -> fall back to Wikimedia Commons
    if (params.allowWikimedia && !params.signal?.aborted) {
      const usableStockHits = stockHits.filter((c) => !isBlacklistedStockCandidate(c, params.query));
      const hasConfidentStockHit = usableStockHits.some((c) => {
        const res = scoreStockMetadataConfidence(params.query, {
          description: c.description,
          tags: c.tags,
        });
        return res.confidence >= LOW_STOCK_CONFIDENCE_THRESHOLD;
      });
      if (usableStockHits.length === 0 || !hasConfidentStockHit) {
        const wmFallbackHits = await searchWikimediaCommonsCandidates({
          query: params.query,
          fetchImpl: params.fetchImpl,
          timeoutMs: params.timeoutMs,
          signal: params.signal,
        });
        pool.push(...wmFallbackHits);
      }
    }
  }

  if (pool.length > 0 && !params.signal?.aborted) {
    stockQueryCache.set(cacheKey, {
      cachedAt: now,
      candidates: pool.map((c) => ({ ...c })),
    });
    while (stockQueryCache.size > STOCK_QUERY_CACHE_MAX_ENTRIES) {
      const oldestKey = stockQueryCache.keys().next().value;
      if (oldestKey !== undefined) stockQueryCache.delete(oldestKey);
      else break;
    }
  }

  return { candidates: pool, cacheHit: false };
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
 * - Smart proper-noun & empty/low-confidence routing to keyless Wikimedia Commons
 * - Highest-contrast clean clip flagged as hero opener
 * - Sequential <=1080p downloads (2 GB RAM safe) + abort cleanup
 */
export async function fetchStockMediaForZeroMode(
  options: FetchStockMediaOptions
): Promise<FetchStockMediaResult> {
  const pexelsKey = (options.pexelsApiKey ?? '').trim();
  const pixabayKey = (options.pixabayApiKey ?? '').trim();
  const allowWikimedia =
    options.allowWikimedia ?? (typeof window !== 'undefined' || Boolean(options.fetchImpl));

  if (!pexelsKey && !pixabayKey && !allowWikimedia) {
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
    timedIntents: options.timedIntents,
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

  const tier3Query = options.allowGenericMoodFallback
    ? getTier3MoodFallbackQuery(options.prompt, options.researchFacts)
    : findTopicMoodFallbackQuery(options.prompt, options.researchFacts);
  const strictRelevance = Boolean(options.strictRelevance);
  const usedIds = new Set<string>();
  const usedUrls = new Set<string>(options.existingMediaUrls ?? []);
  const selectedCandidates: StockCandidate[] = [];
  const allCleanPoolBackup: StockCandidate[] = [];
  const queriesActuallyTried: string[] = [];
  const unmatchedIntentIds: string[] = [];
  let rejectedByBlacklistCount = 0;
  let rejectedByPixelCount = 0;
  let cacheHits = 0;
  let lowConfidenceCount = 0;

  const slotIntents = options.timedIntents ?? [];

  const scoreCandidateConfidenceForSlot = (cand: StockCandidate, slotIndex: number, queryHint: string): number => {
    const intent = slotIntents[slotIndex];
    const win = options.transcriptWindows?.[slotIndex];
    const targetText = intent?.spokenText || win?.text || options.prompt;
    const res = scoreStockMetadataConfidence(`${targetText} ${queryHint}`, {
      description: cand.description,
      tags: cand.tags,
      subject: intent?.subject ?? win?.subject,
      action: intent?.action ?? win?.action,
      context: intent?.context ?? win?.context,
    });
    return res.confidence;
  };

  const pickBestPixelCleanForSlot = async (
    ranked: StockCandidate[],
    slotIndex: number,
    queryHint: string
  ): Promise<StockCandidate | null> => {
    // Re-rank top candidates incorporating provider description & tag relevance
    const enriched = ranked.slice(0, 8).map((cand, origIdx) => {
      const conf = scoreCandidateConfidenceForSlot(cand, slotIndex, queryHint);
      return { cand, conf, origIdx };
    });
    enriched.sort((a, b) => {
      const diff = b.conf - a.conf;
      if (Math.abs(diff) >= 0.08) return diff;
      return a.origIdx - b.origIdx;
    });

    for (const entry of enriched.slice(0, 6)) {
      if (signal?.aborted) return null;
      const cand = entry.cand;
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
      if (strictRelevance && entry.conf < LOW_STOCK_CONFIDENCE_THRESHOLD) {
        continue;
      }
      cand.confidence = entry.conf;
      cand.lowConfidence = entry.conf < LOW_STOCK_CONFIDENCE_THRESHOLD;
      return cand;
    }
    return null;
  };

  // Phase 1: 3-tier metadata + thumbnail pixel pre-check (2 GB RAM safe — zero video bytes loaded yet)
  if (queries.length === 0) {
    return {
      items: [],
      attributions: [],
      queriesUsed: [],
      missingKeys: false,
      warning: 'Sahne metinlerinden güvenilir stok arama sorgusu üretilemedi; nötr metin sahneleri korundu.',
      rejectedByBlacklistCount: 0,
      rejectedByPixelCount: 0,
      fallbackReuseCount: 0,
      lowConfidenceCount: 0,
      unmatchedIntentIds: slotIntents.map((s) => s.id).filter(Boolean),
      cacheHits: 0,
    };
  }
  for (let qi = 0; qi < Math.max(targetCount, queries.length); qi += 1) {
    if (signal?.aborted || selectedCandidates.length >= targetCount) break;
    const baseQuery = queries[qi % queries.length];
    const seenTiers = new Set<string>();
    const tierQueries = [
      baseQuery,
      broadenQueryToTier2(baseQuery),
      tier3Query ?? '',
    ].filter((q) => {
      const k = q.trim().toLowerCase();
      if (!k || seenTiers.has(k)) return false;
      seenTiers.add(k);
      return true;
    });

    let pickedForSlot: StockCandidate | null = null;
    for (let tierIdx = 0; tierIdx < tierQueries.length; tierIdx += 1) {
      if (signal?.aborted) break;
      const tq = tierQueries[tierIdx];
      if (!tq) continue;
      if (!queriesActuallyTried.includes(tq)) queriesActuallyTried.push(tq);

      const queryPrefersWikimedia = Boolean(options.preferWikimedia) || isProperNounOrBrandQuery(tq);
      const poolRes = await queryPoolForBothProviders({
        query: tq,
        targetFormat: options.targetFormat,
        pexelsKey,
        pixabayKey,
        allowWikimedia,
        preferWikimedia: queryPrefersWikimedia,
        fetchImpl,
        timeoutMs,
        signal,
      });
      if (poolRes.cacheHit) cacheHits += 1;

      const ranked = scoreAndFilterStockCandidates(
        poolRes.candidates,
        options.targetFormat,
        usedIds,
        usedUrls,
        () => {
          rejectedByBlacklistCount += 1;
        },
        queryPrefersWikimedia
      );

      if (ranked.length === 0) {
        console.info(`[ZeroMod] Kademe ${tierIdx + 1} sorgusu temiz sonuç vermedi: "${tq}"`);
        continue;
      }

      const clean = await pickBestPixelCleanForSlot(ranked, qi, tq);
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
      if (pickedForSlot.lowConfidence) {
        lowConfidenceCount += 1;
        if (slotIntents[qi]?.id) {
          unmatchedIntentIds.push(slotIntents[qi].id);
        }
      }
      selectedCandidates.push(pickedForSlot);
    } else if (slotIntents[qi]?.id) {
      unmatchedIntentIds.push(slotIntents[qi].id);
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
      const backupConf = scoreCandidateConfidenceForSlot(
        cand,
        selectedCandidates.length,
        cand.matchedQuery || options.prompt
      );
      if (strictRelevance && backupConf < LOW_STOCK_CONFIDENCE_THRESHOLD) {
        continue;
      }
      cand.confidence = backupConf;
      cand.lowConfidence = backupConf < LOW_STOCK_CONFIDENCE_THRESHOLD;
      if (cand.lowConfidence) lowConfidenceCount += 1;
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
      lowConfidenceCount,
      unmatchedIntentIds,
      cacheHits,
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
      lowConfidenceCount,
      unmatchedIntentIds,
      cacheHits,
    };
  }

  // Put the highest-contrast clean & high-confidence candidate first for a dramatic 3-second opening hook
  let heroIdx = 0;
  let bestHeroScore = -1;
  for (let i = 0; i < selectedCandidates.length; i += 1) {
    const confBonus = selectedCandidates[i].lowConfidence ? -25 : Math.round((selectedCandidates[i].confidence ?? 0.5) * 20);
    const s =
      (selectedCandidates[i].contrastScore ?? 50) +
      (selectedCandidates[i].kind === 'video' ? 12 : 0) +
      confBonus;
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
        lowConfidenceCount,
        unmatchedIntentIds,
        cacheHits,
      };
    }

    const cand = selectedCandidates[i];
    const providerLabel =
      cand.provider === 'pexels'
        ? 'Pexels'
        : cand.provider === 'wikimedia'
          ? 'Wikimedia Commons'
          : 'Pixabay';
    options.onProgress?.({
      current: i + 1,
      total: selectedCandidates.length,
      message: `Stok medya indiriliyor: ${i + 1}/${selectedCandidates.length}`,
      detail: `${providerLabel} · ${cand.kind === 'video' ? 'Video' : 'Fotoğraf'} (${cand.width}×${cand.height})`,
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

      const { item, attribution } = buildMediaItemFromStockCandidate(cand, blob, i);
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
          lowConfidenceCount,
          unmatchedIntentIds,
          cacheHits,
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
      `[ZeroMod] ${items.length}/${targetCount} benzersiz medya bulundu; kalan ${fallbackReuseCount} sahne odak kırpma (crop/zoom) veya konu kartı ile tamamlanacak.`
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
    lowConfidenceCount,
    unmatchedIntentIds,
    cacheHits,
  };
}

export interface ZeroSceneNarrationChunk {
  sceneIndex: number;
  sceneId: string;
  text: string;
}

/**
 * Generates 2-3 focused search queries strictly from a single scene's spoken/narration text
 * (never from the global video prompt).
 */
export function buildFocusedSceneStockQueries(
  spokenText: string,
  maxQueries = 3
): string[] {
  const clean = (spokenText || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const cap = Math.max(1, Math.min(3, Math.round(maxQueries)));
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (q: string) => {
    const t = q.replace(/\s+/g, ' ').trim();
    const k = t.toLowerCase();
    if (!t || t.length < 3 || seen.has(k) || out.length >= cap) return;
    seen.add(k);
    out.push(t);
  };

  for (const [pattern, enQuery] of TR_TO_EN_DICT) {
    pattern.lastIndex = 0;
    if (pattern.test(clean)) {
      add(enQuery);
    }
  }

  if (out.length < cap) {
    const asciiWords = clean
      .replace(/[^a-zA-Z\s]/g, ' ')
      .split(/\s+/)
      .filter(
        (w) =>
          w.length >= 4 &&
          !/^(shorts|reels|tiktok|video|youtube|wero|studio|format|dakika|saniye|icin|gibi|daha|olan|bu|ve|ile|ancak|fakat)$/i.test(
            w
          )
      );
    for (let i = 0; i < asciiWords.length && out.length < cap; i += 2) {
      const phrase = asciiWords.slice(i, i + 3).join(' ');
      if (phrase.length >= 4) add(phrase);
    }
  }

  return out.slice(0, cap);
}

/**
 * Unconditionally builds scene-aligned narration windows from subtitles OR TTS `sceneChunks`
 * (proportional to text length across `ttsDurationSec`) OR scene durations.
 * Never skips alignment just because `subtitles` is empty.
 */
export function buildSceneNarrationStockWindows(params: {
  scenes: Array<{ id: string; title?: string; subtitle?: string; duration?: number }>;
  sceneChunks?: ZeroSceneNarrationChunk[];
  subtitles?: Array<{ startSec: number; endSec: number; words: Array<{ text: string }> }>;
  ttsDurationSec?: number;
}): TranscriptWindowForStock[] {
  const { scenes, sceneChunks, subtitles, ttsDurationSec } = params;
  if (Array.isArray(subtitles) && subtitles.length > 0) {
    const fromSubs = extractTranscriptWindowsForStockQueries(subtitles, Math.max(1, scenes.length));
    if (fromSubs.length > 0) return fromSubs;
  }

  const chunkBySceneIdx = new Map<number, string>();
  const chunkBySceneId = new Map<string, string>();
  if (Array.isArray(sceneChunks)) {
    for (const ch of sceneChunks) {
      if (!ch?.text?.trim()) continue;
      if (typeof ch.sceneIndex === 'number') {
        const prev = chunkBySceneIdx.get(ch.sceneIndex) ?? '';
        chunkBySceneIdx.set(ch.sceneIndex, `${prev} ${ch.text}`.trim());
      }
      if (ch.sceneId) {
        const prev = chunkBySceneId.get(ch.sceneId) ?? '';
        chunkBySceneId.set(ch.sceneId, `${prev} ${ch.text}`.trim());
      }
    }
  }

  const rawEntries = scenes.map((sc, idx) => {
    const text =
      chunkBySceneId.get(sc.id) ||
      chunkBySceneIdx.get(idx) ||
      [sc.title, sc.subtitle].filter(Boolean).join('. ').trim();
    const baseDur =
      typeof sc.duration === 'number' && Number.isFinite(sc.duration) && sc.duration > 0
        ? sc.duration
        : 4;
    const weight = Math.max(1, text.length || baseDur * 10);
    return { sc, idx, text, baseDur, weight };
  });

  const useTtsDuration =
    typeof ttsDurationSec === 'number' && Number.isFinite(ttsDurationSec) && ttsDurationSec > 0;
  const totalWeight = rawEntries.reduce((acc, e) => acc + e.weight, 0) || 1;
  let cursor = 0;

  return rawEntries
    .map((entry) => {
      const dur = useTtsDuration
        ? Math.max(1.2, (entry.weight / totalWeight) * ttsDurationSec!)
        : entry.baseDur;
      const startSec = Math.round(cursor * 100) / 100;
      const endSec = Math.round((cursor + dur) * 100) / 100;
      cursor += dur;
      return {
        startSec,
        endSec,
        text: entry.text,
        intentId: entry.sc.id,
        timingPrecision: useTtsDuration ? ('word' as const) : ('approx' as const),
      };
    })
    .filter((w) => w.text.length >= 3);
}

/**
 * Converts a media scene lacking a confident stock visual into a clean neutral/text-focused scene.
 */
export function downgradeSceneToNeutralTextFallback<
  T extends {
    id: string;
    type: string;
    templateId: number;
    title: string;
    subtitle: string;
    duration: number;
    transition: any;
    transitionDuration: number;
    motionStyle: any;
    textAnimation: any;
  },
>(scene: T, index: number): any {
  const safeTemplateId = ((index % 12) + 1);
  return {
    id: scene.id,
    type: 'title',
    templateId: safeTemplateId,
    kicker: '',
    title: scene.title || '',
    subtitle: scene.subtitle || '',
    duration: scene.duration,
    transition: scene.transition,
    transitionDuration: scene.transitionDuration,
    motionStyle: scene.motionStyle,
    textAnimation: scene.textAnimation,
  };
}

/**
 * Collects clean, deduplicated stock provider/author attributions strictly for stock items
 * that actually appear in the final scenes (ready for YouTube packager description credits).
 */
export function collectCleanStockAttributions(
  scenes: Array<{
    type?: string;
    mediaId?: string;
    mediaSlots?: Array<{ mediaId?: string }>;
  }>,
  visualItems: MediaItem[]
): StockMediaAttribution[] {
  const usedIds = new Set<string>();
  for (const sc of scenes) {
    if (sc.type !== 'media') continue;
    if (sc.mediaId) usedIds.add(sc.mediaId);
    if (Array.isArray(sc.mediaSlots)) {
      for (const sl of sc.mediaSlots) {
        if (sl?.mediaId) usedIds.add(sl.mediaId);
      }
    }
  }
  const byId = new Map(visualItems.map((v) => [v.id, v]));
  const dedup = new Map<string, StockMediaAttribution>();
  for (const mid of usedIds) {
    const item = byId.get(mid);
    const attr = item?.isTemporaryStock ? item.stockAttribution : undefined;
    if (!attr || !attr.provider || !attr.id) continue;
    const key = `${attr.provider}:${attr.id}`;
    if (!dedup.has(key)) {
      dedup.set(key, {
        provider: attr.provider,
        id: attr.id,
        author: (
          attr.author ||
          (attr.provider === 'pexels'
            ? 'Pexels'
            : attr.provider === 'wikimedia'
              ? 'Wikimedia Commons'
              : 'Pixabay')
        ).trim(),
        ...(attr.authorUrl ? { authorUrl: attr.authorUrl } : {}),
        sourceUrl: attr.sourceUrl,
        kind: attr.kind,
        ...(attr.description ? { description: attr.description } : {}),
        ...(attr.tags ? { tags: attr.tags } : {}),
        ...(attr.matchedQuery ? { matchedQuery: attr.matchedQuery } : {}),
        ...(typeof attr.confidence === 'number' ? { confidence: attr.confidence } : {}),
        ...(attr.lowConfidence ? { lowConfidence: attr.lowConfidence } : {}),
      });
    }
  }
  return Array.from(dedup.values());
}

/**
 * Unconditionally aligns Zero Mode stock media to scene narration windows (using subtitles when
 * available, or TTS `sceneChunks` / `ttsDurationSec`, or scene durations) and replaces any
 * unmatched/low-confidence media scene with a neutral text fallback ("yanlış görsel yerine görsel yok").
 */
export function alignZeroModeStockToSceneWindows<
  T extends {
    id: string;
    type: string;
    templateId: number;
    title: string;
    subtitle: string;
    duration: number;
    transition: any;
    transitionDuration: number;
    motionStyle: any;
    textAnimation: any;
    mediaId?: string;
    mediaSlots?: Array<{ mediaId?: string; [k: string]: any }>;
  },
>(params: {
  scenes: T[];
  stockItems: MediaItem[];
  sceneChunks?: ZeroSceneNarrationChunk[];
  subtitles?: Array<{ startSec: number; endSec: number; words: Array<{ text: string }> }>;
  ttsDurationSec?: number;
  minConfidence?: number;
}): {
  scenes: T[];
  visualOrder: MediaItem[];
  matchedCount: number;
  neutralFallbackCount: number;
  windows: TranscriptWindowForStock[];
} {
  const { scenes, stockItems, sceneChunks, subtitles, ttsDurationSec } = params;
  const windows = buildSceneNarrationStockWindows({
    scenes,
    sceneChunks,
    subtitles,
    ttsDurationSec,
  });
  const byId = new Map(stockItems.map((it) => [it.id, it]));
  const matches = matchStockMediaToSceneWindows({
    stockItems,
    windows,
    minConfidence: params.minConfidence ?? LOW_STOCK_CONFIDENCE_THRESHOLD,
  });
  const matchBySceneId = new Map<string, (typeof matches)[number]>();
  for (let i = 0; i < matches.length; i += 1) {
    const m = matches[i];
    if (m.window.intentId) {
      matchBySceneId.set(m.window.intentId, m);
    } else if (scenes[i]?.id) {
      matchBySceneId.set(scenes[i].id, m);
    }
  }
  const winBySceneId = new Map<string, TranscriptWindowForStock>();
  for (const w of windows) {
    if (w.intentId) winBySceneId.set(w.intentId, w);
  }

  let matchedCount = 0;
  let neutralFallbackCount = 0;
  const orderedIds: string[] = [];
  const seenIds = new Set<string>();
  const usedMediaTemplateIds = new Set<number>();

  const nextScenes = scenes.map((sc, idx) => {
    const lockedWin = winBySceneId.get(sc.id);
    const lockedDur =
      ttsDurationSec && lockedWin
        ? Math.max(1.2, Math.round((lockedWin.endSec - lockedWin.startSec) * 100) / 100)
        : sc.duration;

    // Preserve CTA & stat scenes verbatim (only lock duration to TTS chunk if present)
    if (sc.type === 'cta' || sc.type === 'stat') {
      return { ...sc, duration: lockedDur } as T;
    }

    const match = matchBySceneId.get(sc.id);
    const matchedItem =
      match && !match.lowConfidence && match.mediaId ? byId.get(match.mediaId) : undefined;
    const isUsableStock = Boolean(
      matchedItem && (!matchedItem.isTemporaryStock || !matchedItem.stockAttribution?.lowConfidence)
    );

    if (isUsableStock && matchedItem) {
      matchedCount += 1;
      if (!seenIds.has(matchedItem.id)) {
        seenIds.add(matchedItem.id);
        orderedIds.push(matchedItem.id);
      }
      let nextTemplateId = sc.type === 'media' ? sc.templateId : ((idx % 12) + 1);
      if (usedMediaTemplateIds.has(nextTemplateId)) {
        for (let cand = 1; cand <= 24; cand += 1) {
          if (!usedMediaTemplateIds.has(cand)) {
            nextTemplateId = cand;
            break;
          }
        }
      }
      usedMediaTemplateIds.add(nextTemplateId);
      return {
        ...sc,
        type: 'media',
        templateId: nextTemplateId,
        duration: lockedDur,
        layout: 'fullscreen',
        fit: 'cover',
        showCaption: true,
        muteVideo: true,
        mediaStartOffset: 0,
        mediaId: matchedItem.id,
        ...(matchedItem.kind === 'image' ? { kenBurns: true } : {}),
        mediaSlots: [
          {
            mediaId: matchedItem.id,
            muteVideo: true,
            startOffset: 0,
            ...(matchedItem.kind === 'image' ? { kenBurns: true } : {}),
          },
        ],
      } as unknown as T;
    }

    // No confident matching stock: downgrade media scene to neutral text-focused scene ("yanlış görsel yerine görsel yok")
    if (sc.type === 'media') {
      neutralFallbackCount += 1;
      return downgradeSceneToNeutralTextFallback({ ...sc, duration: lockedDur }, idx) as T;
    }

    return { ...sc, duration: lockedDur } as T;
  });

  const visualOrder = orderedIds.map((id) => byId.get(id)!).filter(Boolean);
  for (const item of stockItems) {
    if (!seenIds.has(item.id)) visualOrder.push(item);
  }

  return {
    scenes: nextScenes,
    visualOrder,
    matchedCount,
    neutralFallbackCount,
    windows,
  };
}
